from django.db import migrations, models
from django.db.models import Q
from django.db.models.functions import Trim


class Migration(migrations.Migration):

    dependencies = [
        ("lending", "0005_annualborrowerroster_annualborrowerrosterentry_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="borrower",
            name="display_name",
            field=models.CharField(blank=True, default="", max_length=255),
        ),
        migrations.AddConstraint(
            model_name="borrower",
            constraint=models.CheckConstraint(
                condition=Q(display_name=Trim("display_name")),
                name="lending_borrower_display_name_trimmed",
            ),
        ),
    ]
